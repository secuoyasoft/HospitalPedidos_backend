import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Enum_Role, Movement, Movement_Type, Prisma } from '@prisma/client';
import {
  canConvertMeasure,
  convertMeasure,
  hasAtMostTwoDecimals,
  roundQuantity,
} from '../utils/measure-conversion.util';

@Injectable()
export class MovementsService {
  constructor(private prisma: PrismaService) {}

  async getDashboardStats(
    startDateStr: string,
    endDateStr: string,
    hospitalIdStr?: string,
  ) {
    const startDate = startDateStr ? new Date(startDateStr) : new Date(0);
    const endDate = endDateStr ? new Date(endDateStr) : new Date();

    // Ensure endDate covers the entire day
    if (endDateStr) {
      endDate.setHours(23, 59, 59, 999);
    }

    const whereClause: any = {
      date: {
        gte: startDate,
        lte: endDate,
      },
    };

    if (hospitalIdStr) {
      whereClause.hospital_id = parseInt(hospitalIdStr, 10);
    }

    const totalEntries = await this.prisma.movement.count({
      where: {
        ...whereClause,
        movement_type: Movement_Type.IN,
      },
    });

    const totalExits = await this.prisma.movement.count({
      where: {
        ...whereClause,
        movement_type: Movement_Type.OUT,
      },
    });

    const costAgg = await this.prisma.movement.aggregate({
      where: whereClause,
      _sum: {
        cost: true,
      },
    });
    const totalCost = costAgg._sum.cost || 0;

    const topProductsRaw = await this.prisma.movement.groupBy({
      by: ['product_name'],
      where: {
        ...whereClause,
        movement_type: Movement_Type.IN,
      },
      _count: {
        product_name: true,
      },
      orderBy: {
        _count: {
          product_name: 'desc',
        },
      },
      take: 3,
    });

    const topProducts = topProductsRaw.map((p) => ({
      name: p.product_name,
      count: p._count.product_name,
    }));

    return {
      totalEntries,
      totalExits,
      totalCost,
      topProducts,
    };
  }

  async getMovements(
    startDateStr?: string,
    endDateStr?: string,
    hospitalIdStr?: string,
  ) {
    const whereClause: any = {};
    if (startDateStr || endDateStr) {
      whereClause.date = {};
      if (startDateStr) {
        whereClause.date.gte = new Date(startDateStr);
      }
      if (endDateStr) {
        const endDate = new Date(endDateStr);
        endDate.setHours(23, 59, 59, 999);
        whereClause.date.lte = endDate;
      }
    }

    if (hospitalIdStr) {
      whereClause.hospital_id = parseInt(hospitalIdStr, 10);
    }

    const movements = await this.prisma.movement.findMany({
      where: whereClause,
      orderBy: { date: 'desc' },
    });
    return movements.map((movement) => ({
      ...movement,
      quantity: roundQuantity(movement.quantity),
    }));
  }

  async adjustStock(
    adjustment: {
      productId: number;
      hospitalId: number;
      targetQuantity: number;
    },
    user: { userId: number; roles: Enum_Role[] },
  ) {
    const { productId, hospitalId, targetQuantity } = adjustment;
    if (
      !Number.isInteger(user.userId) ||
      !Number.isInteger(productId) ||
      !Number.isInteger(hospitalId) ||
      !Number.isFinite(targetQuantity) ||
      targetQuantity < 0 ||
      !hasAtMostTwoDecimals(targetQuantity)
    ) {
      throw new BadRequestException('Los datos del ajuste no son válidos.');
    }

    if (!user.roles.includes(Enum_Role.ADMINISTRATOR)) {
      throw new ForbiddenException(
        'Solo los administradores pueden ajustar el inventario.',
      );
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const [hospital, product] = await Promise.all([
              tx.hospital.findUnique({ where: { id: hospitalId } }),
              tx.product.findUnique({ where: { id: productId } }),
            ]);

            if (!hospital) {
              throw new NotFoundException(
                'No se encontró el hospital seleccionado.',
              );
            }
            if (!product) {
              throw new NotFoundException('No se encontró el producto.');
            }

            const currentStock = await tx.hospitalStock.findUnique({
              where: {
                product_id_hospital_id: {
                  product_id: productId,
                  hospital_id: hospitalId,
                },
              },
            });
            const currentQuantity = roundQuantity(currentStock?.quantity ?? 0);

            if (targetQuantity <= currentQuantity) {
              throw new BadRequestException(
                `La nueva cantidad debe ser mayor al stock actual (${currentQuantity}).`,
              );
            }

            const now = new Date();
            const normalizedTargetQuantity = roundQuantity(targetQuantity);
            const difference = roundQuantity(
              normalizedTargetQuantity - currentQuantity,
            );
            const preferredMeasure =
              product.preferred_measure?.trim() || 'Unidad';

            if (currentStock) {
              const updated = await tx.hospitalStock.updateMany({
                where: {
                  id: currentStock.id,
                  quantity: currentStock!.quantity,
                },
                data: {
                  product_name: product.name,
                  quantity: normalizedTargetQuantity,
                  last_entry_date: now,
                },
              });
              if (updated.count !== 1) {
                throw new ConflictException(
                  'El inventario cambió durante el ajuste. Actualiza la pantalla e inténtalo de nuevo.',
                );
              }
            } else {
              await tx.hospitalStock.create({
                data: {
                  product_id: product.id,
                  product_name: product.name,
                  hospital_id: hospitalId,
                  quantity: normalizedTargetQuantity,
                  last_entry_date: now,
                },
              });
            }

            const movement = await tx.movement.create({
              data: {
                product_id: product.id,
                product_name: product.name,
                quantity: difference,
                measure: preferredMeasure,
                movement_type: Movement_Type.IN,
                cost: 0,
                date: now,
                observation: 'AJUSTE MANUAL',
                hospital_id: hospitalId,
              },
            });

            return {
              stock: {
                product_id: product.id,
                hospital_id: hospitalId,
                quantity: normalizedTargetQuantity,
                last_entry_date: now,
              },
              movement,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'P2034' && attempt < 2) continue;
        if (code === 'P2002') {
          throw new ConflictException(
            'El inventario cambió durante el ajuste. Actualiza la pantalla e inténtalo de nuevo.',
          );
        }
        throw error;
      }
    }

    throw new ConflictException(
      'No se pudo completar el ajuste. Actualiza la pantalla e inténtalo de nuevo.',
    );
  }

  async transferBetweenHospitals(transfer: {
    sourceHospitalId: number;
    destinationHospitalId: number;
    items: Array<{
      productId: number;
      quantity: number;
      measure: string;
      observation?: string;
    }>;
  }) {
    const { sourceHospitalId, destinationHospitalId, items } = transfer;

    if (
      !Number.isInteger(sourceHospitalId) ||
      !Number.isInteger(destinationHospitalId) ||
      sourceHospitalId <= 0 ||
      destinationHospitalId <= 0 ||
      sourceHospitalId === destinationHospitalId ||
      !Array.isArray(items) ||
      items.length === 0
    ) {
      throw new BadRequestException(
        'Selecciona hospitales distintos y agrega al menos un producto.',
      );
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const [sourceHospital, destinationHospital] = await Promise.all([
              tx.hospital.findUnique({ where: { id: sourceHospitalId } }),
              tx.hospital.findUnique({ where: { id: destinationHospitalId } }),
            ]);

            if (!sourceHospital || !destinationHospital) {
              throw new NotFoundException(
                'No se encontró uno de los hospitales seleccionados.',
              );
            }

            const preparedItems: Array<{
              productId: number;
              productName: string;
              quantity: number;
              measure: string;
              observation?: string;
            }> = [];
            const productTotals = new Map<
              number,
              { productName: string; quantity: number; measure: string }
            >();

            for (const item of items) {
              if (
                !Number.isInteger(item.productId) ||
                item.productId <= 0 ||
                !Number.isFinite(item.quantity) ||
                item.quantity <= 0 ||
                !hasAtMostTwoDecimals(item.quantity) ||
                typeof item.measure !== 'string' ||
                !item.measure.trim()
              ) {
                throw new BadRequestException(
                  'Los datos de uno de los productos no son válidos.',
                );
              }

              const product = await tx.product.findUnique({
                where: { id: item.productId },
              });
              if (!product) {
                throw new NotFoundException(
                  `No se encontró el producto ${item.productId}.`,
                );
              }

              const preferredMeasure =
                product.preferred_measure?.trim() || 'Unidad';
              const inputMeasure = item.measure.trim();
              if (!canConvertMeasure(inputMeasure, preferredMeasure)) {
                throw new BadRequestException(
                  `No existe conversión de ${inputMeasure} a ${preferredMeasure} para ${product.name}.`,
                );
              }

              const convertedQuantity = convertMeasure(
                item.quantity,
                inputMeasure,
                preferredMeasure,
              );
              if (
                !Number.isFinite(convertedQuantity) ||
                convertedQuantity <= 0
              ) {
                throw new BadRequestException(
                  `La cantidad de ${product.name} no es válida.`,
                );
              }

              preparedItems.push({
                productId: product.id,
                productName: product.name,
                quantity: convertedQuantity,
                measure: preferredMeasure,
                observation: item.observation?.trim() || undefined,
              });

              const previousTotal = productTotals.get(product.id);
              productTotals.set(product.id, {
                productName: product.name,
                quantity: roundQuantity(
                  (previousTotal?.quantity ?? 0) + convertedQuantity,
                ),
                measure: preferredMeasure,
              });
            }

            const now = new Date();
            const transferObservation = `traspaso bodega: ${sourceHospital.name}, ${destinationHospital.name}`;

            for (const [productId, total] of productTotals) {
              const sourceStock = await tx.hospitalStock.findUnique({
                where: {
                  product_id_hospital_id: {
                    product_id: productId,
                    hospital_id: sourceHospitalId,
                  },
                },
              });
              const availableQuantity = roundQuantity(
                sourceStock?.quantity ?? 0,
              );
              if (availableQuantity < total.quantity) {
                throw new BadRequestException(
                  `Stock insuficiente para ${total.productName}. Disponible: ${availableQuantity} ${total.measure}; solicitado: ${total.quantity} ${total.measure}. No se realizó ningún traslado.`,
                );
              }

              const sourceUpdate = await tx.hospitalStock.updateMany({
                where: {
                  id: sourceStock!.id,
                  quantity: sourceStock!.quantity,
                },
                data: {
                  quantity: roundQuantity(availableQuantity - total.quantity),
                  last_exit_date: now,
                },
              });
              if (sourceUpdate.count !== 1) {
                throw new ConflictException(
                  `El stock de ${total.productName} cambió durante el traslado. Actualiza la pantalla e inténtalo de nuevo.`,
                );
              }

              const destinationStock = await tx.hospitalStock.findUnique({
                where: {
                  product_id_hospital_id: {
                    product_id: productId,
                    hospital_id: destinationHospitalId,
                  },
                },
              });
              if (destinationStock) {
                const destinationUpdate = await tx.hospitalStock.updateMany({
                  where: {
                    id: destinationStock.id,
                    quantity: destinationStock.quantity,
                  },
                  data: {
                    product_name: total.productName,
                    quantity: roundQuantity(
                      destinationStock.quantity + total.quantity,
                    ),
                    last_entry_date: now,
                  },
                });
                if (destinationUpdate.count !== 1) {
                  throw new ConflictException(
                    'El stock destino cambio durante el traslado. Actualiza la pantalla e intentalo de nuevo.',
                  );
                }
              } else {
                await tx.hospitalStock.create({
                  data: {
                    product_id: productId,
                    product_name: total.productName,
                    hospital_id: destinationHospitalId,
                    quantity: total.quantity,
                    last_entry_date: now,
                  },
                });
              }
            }

            const movements: Array<{ outgoing: Movement; incoming: Movement }> =
              [];
            for (const item of preparedItems) {
              const observation = [item.observation, transferObservation]
                .filter((part) => part != null && part.length > 0)
                .join(' | ');
              const commonData = {
                product_id: item.productId,
                product_name: item.productName,
                quantity: item.quantity,
                measure: item.measure,
                cost: 0,
                date: now,
                observation,
              };

              const outgoing = await tx.movement.create({
                data: {
                  ...commonData,
                  movement_type: Movement_Type.OUT,
                  hospital_id: sourceHospitalId,
                },
              });
              const incoming = await tx.movement.create({
                data: {
                  ...commonData,
                  movement_type: Movement_Type.IN,
                  hospital_id: destinationHospitalId,
                },
              });
              movements.push({ outgoing, incoming });
            }

            return {
              sourceHospital: sourceHospital.name,
              destinationHospital: destinationHospital.name,
              movements,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'P2034' && attempt < 2) continue;
        if (code === 'P2002') {
          throw new ConflictException(
            'El inventario cambió durante el traslado. Actualiza la pantalla e inténtalo de nuevo.',
          );
        }
        throw error;
      }
    }

    throw new ConflictException(
      'No se pudo completar el traslado. Actualiza la pantalla e inténtalo de nuevo.',
    );
  }

  async createBulkOut(data: any[]) {
    // data should be an array of objects:
    // { productId: number, product_name: string, quantity: number, measure: string, hospital_id: number, observation?: string }

    const operations: any[] = [];
    for (const item of data) {
      const product = await this.prisma.product.findUnique({
        where: { id: item.productId },
      });

      if (
        !Number.isFinite(item.quantity) ||
        !hasAtMostTwoDecimals(item.quantity)
      ) {
        throw new BadRequestException(
          'La cantidad debe ser válida y tener como máximo 2 decimales.',
        );
      }

      let finalQuantity = roundQuantity(item.quantity);
      let measureToSave = item.measure;

      if (product && product.preferred_measure) {
        finalQuantity = roundQuantity(
          convertMeasure(
            item.quantity,
            item.measure,
            product.preferred_measure,
          ),
        );
        measureToSave = product.preferred_measure;
      }

      // 1. Register movement
      operations.push(
        this.prisma.movement.create({
          data: {
            product_id: item.productId,
            product_name: item.product_name,
            quantity: finalQuantity,
            measure: measureToSave,
            movement_type: Movement_Type.OUT,
            cost: 0,
            date: new Date(),
            observation: item.observation,
            hospital_id: item.hospital_id,
          },
        }),
      );

      // 2. Update HospitalStock and last_exit_date
      const stockRecord = await this.prisma.hospitalStock.findFirst({
        where: {
          product_id: item.productId,
          hospital_id: item.hospital_id,
        },
      });

      if (!stockRecord || roundQuantity(stockRecord.quantity) < finalQuantity) {
        throw new BadRequestException(
          `Stock insuficiente para el producto ${item.product_name}`,
        );
      }

      operations.push(
        this.prisma.hospitalStock.update({
          where: { id: stockRecord.id },
          data: {
            quantity: roundQuantity(
              roundQuantity(stockRecord.quantity) - finalQuantity,
            ),
            last_exit_date: new Date(),
          },
        }),
      );
    }

    return await this.prisma.$transaction(operations);
  }
}
