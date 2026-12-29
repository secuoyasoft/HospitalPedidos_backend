//jwt.strategy.ts
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly usersService: UsersService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'secretKey', // Cambia esto
    });
  }

  async validate(payload: any) {
    if (payload.tokenVersion !== 1) {
      throw new UnauthorizedException(
        'Vuelve a iniciar sesión para continuar.',
      );
    }
    const user = await this.usersService.findAuthUserById(Number(payload.sub));
    if (!user) {
      throw new UnauthorizedException('El usuario del token ya no existe.');
    }
    const roles = user.userRoles.map((userRole) => userRole.role);
    return {
      sub: user.id,
      email: user.email,
      role: user.role,
      roles,
      full_name: user.full_name,
      position: user.position,
    };
  }
}
