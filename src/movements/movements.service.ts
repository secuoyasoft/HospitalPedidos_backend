import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Enum_Role, Movement_Type, Prisma } from '@prisma/client';
import { convertMeasure } from '../utils/measure-conversion.util';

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

    return this.prisma.movement.findMany({
      where: whereClause,
      orderBy: { date: 'desc' },
    });
  }

  async adjustStock(
    adjustment: {
      productId: number;
      hospitalId: number;
      targetQuantity: number;
    },
    user: { userId: number; role: Enum_Role },
  ) {
    const { productId, hospitalId, targetQuantity } = adjustment;
    if (
      !Number.isInteger(user.userId) ||
      !Number.isInteger(productId) ||
      !Number.isInteger(hospitalId) ||
      !Number.isFinite(targetQuantity) ||
      targetQuantity < 0
    ) {
      throw new BadRequestException('Los datos del ajuste no son válidos.');
    }

    if (user.role !== Enum_Role.ADMINISTRATOR) {
      const assignment = await this.prisma.userHospital.findFirst({
        where: {
          user_id: user.userId,
          hospital_id: hospitalId,
          is_active: true,
        },
      });
      if (!assignment) {
        throw new ForbiddenException(
          'No tienes permiso para modificar el inventario de este hospital.',
        );
      }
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
            const currentQuantity = currentStock?.quantity ?? 0;

            if (targetQuantity <= currentQuantity) {
              throw new BadRequestException(
                `La nueva cantidad debe ser mayor al stock actual (${currentQuantity}).`,
              );
            }

            const now = new Date();
            const difference = targetQuantity - currentQuantity;
            const preferredMeasure =
              product.preferred_measure?.trim() || 'Unidad';

            if (currentStock) {
              const updated = await tx.hospitalStock.updateMany({
                where: {
                  id: currentStock.id,
                  quantity: currentQuantity,
                },
                data: {
                  product_name: product.name,
                  quantity: targetQuantity,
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
                  quantity: targetQuantity,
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
                quantity: targetQuantity,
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

  async createBulkOut(data: any[]) {
    // data should be an array of objects:
    // { productId: number, product_name: string, quantity: number, measure: string, hospital_id: number, observation?: string }

    const operations: any[] = [];
    for (const item of data) {
      const product = await this.prisma.product.findUnique({
        where: { id: item.productId },
      });

      let finalQuantity = item.quantity;
      let measureToSave = item.measure;

      if (product && product.preferred_measure) {
        finalQuantity = convertMeasure(
          item.quantity,
          item.measure,
          product.preferred_measure,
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

      if (!stockRecord || stockRecord.quantity <= 0) {
        throw new Error(
          `Stock insuficiente para el producto ${item.product_name}`,
        );
      }

      operations.push(
        this.prisma.hospitalStock.update({
          where: { id: stockRecord.id },
          data: {
            quantity: { decrement: finalQuantity },
            last_exit_date: new Date(),
          },
        }),
      );
    }

    return await this.prisma.$transaction(operations);
  }
}
