// src/users/users.service.ts
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  private toUserResponse(user: any) {
    const { userRoles = [], ...userData } = user;
    return { ...userData, roles: userRoles.map((userRole) => userRole.role) };
  }

  // MÉTODO NECESARIO: Buscar por email (username)
  async findByEmail(email: string) {
    return await this.prisma.user.findUnique({
      where: {
        email: email.toLowerCase().trim(),
      },
      include: { userRoles: { select: { role: true } } },
    });
  }

  // MÉTODO ALTERNATIVO (para mantener compatibilidad)
  async findByUsername(email: string) {
    return this.findByEmail(email);
  }

  async findAuthUserById(id: number) {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        full_name: true,
        position: true,
        role: true,
        userRoles: { select: { role: true } },
      },
    });
  }

  // CREAR USUARIO con password hasheado
  async create(createUserDto: CreateUserDto) {
    const roles = [
      ...new Set(
        createUserDto.roles ?? (createUserDto.role ? [createUserDto.role] : []),
      ),
    ];
    if (roles.length === 0) {
      throw new BadRequestException('Asigna al menos un rol al usuario.');
    }
    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    const newUser = await this.prisma.user.create({
      data: {
        full_name: createUserDto.full_name,
        position: createUserDto.position,
        role: roles[0],
        email: createUserDto.email.toLowerCase().trim(),
        phone: createUserDto.phone,
        password: hashedPassword,
        userRoles: { create: roles.map((role) => ({ role })) },
      },
      select: {
        id: true,
        full_name: true,
        position: true,
        role: true,
        email: true,
        phone: true,
        userRoles: { select: { role: true } },
      },
    });
    return this.toUserResponse(newUser);
  }

  async findAll() {
    const users = await this.prisma.user.findMany({
      select: {
        id: true,
        full_name: true,
        position: true,
        role: true,
        userRoles: { select: { role: true } },
        email: true,
        phone: true,
        address: true,
      },
    });
    return users.map((user) => this.toUserResponse(user));
  }

  async findOne(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        full_name: true,
        position: true,
        role: true,
        userRoles: { select: { role: true } },
        email: true,
        phone: true,
        address: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
    }

    return this.toUserResponse(user);
  }

  async update(id: number, updateUserDto: UpdateUserDto) {
    const { roles, role, ...userData } = updateUserDto;
    if (userData.password) {
      userData.password = await bcrypt.hash(userData.password, 10);
    }

    const assignedRoles = roles ?? (role ? [role] : undefined);
    if (assignedRoles && assignedRoles.length === 0) {
      throw new BadRequestException(
        'El usuario debe conservar al menos un rol.',
      );
    }
    const normalizedData = {
      ...userData,
      ...(userData.email ? { email: userData.email.toLowerCase().trim() } : {}),
      ...(assignedRoles
        ? {
            role: assignedRoles[0],
            userRoles: {
              deleteMany: {},
              create: [...new Set(assignedRoles)].map((assignedRole) => ({
                role: assignedRole,
              })),
            },
          }
        : {}),
    };

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: normalizedData,
      select: {
        id: true,
        full_name: true,
        position: true,
        role: true,
        email: true,
        phone: true,
        userRoles: { select: { role: true } },
      },
    });
    return this.toUserResponse(updatedUser);
  }

  async remove(id: number) {
    await this.prisma.userHospital.deleteMany({ where: { user_id: id } });
    return await this.prisma.user.delete({
      where: { id },
    });
  }

  // MÉTODO PARA VALIDACIÓN DIRECTA (opcional)
  async validateUser(email: string, password: string): Promise<any> {
    const user = await this.findByEmail(email);

    if (!user) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return null;
    }

    // Retornar sin password
    const { password: _, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }
}
