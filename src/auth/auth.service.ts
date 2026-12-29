// src/auth/auth.service.ts - VERSIÓN COMPLETA
import { Injectable } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  async validateUser(email: string, password: string): Promise<any> {
    console.log(`🔍 AuthService: Buscando usuario por email: ${email}`);
    const user = await this.usersService.findByEmail(email);

    if (user) {
      console.log('✅ Usuario encontrado en BD');
      // console.log('🔑 Hash almacenado:', user.password); // Descomentar solo si es necesario depurar hashes

      const isMatch = await bcrypt.compare(password, user.password);
      console.log(`🔐 Resultado de comparación de contraseña: ${isMatch}`);

      if (isMatch) {
        const { password, ...result } = user;
        return result;
      }
    } else {
      console.log('❌ Usuario NO encontrado en BD');
    }
    return null;
  }

  async login(user: any) {
    const roles = (user.userRoles ?? []).map((userRole) => userRole.role);
    const payload = {
      email: user.email,
      sub: user.id,
      tokenVersion: 1,
    };

    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.id,
        full_name: user.full_name,
        position: user.position,
        role: user.role,
        roles,
        email: user.email,
      },
    };
  }
}
