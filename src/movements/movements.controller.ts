import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ManualStockAdjustmentDto } from './dto/manual-stock-adjustment.dto';
import { WarehouseTransferDto } from './dto/warehouse-transfer.dto';
import { MovementsService } from './movements.service';
import { Enum_Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@Controller('movements')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(Enum_Role.ADMINISTRATOR)
export class MovementsController {
  constructor(private readonly movementsService: MovementsService) {}

  @Get('dashboard-stats')
  getDashboardStats(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('hospitalId') hospitalId?: string,
  ) {
    return this.movementsService.getDashboardStats(
      startDate,
      endDate,
      hospitalId,
    );
  }

  @Get()
  getMovements(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('hospitalId') hospitalId?: string,
  ) {
    return this.movementsService.getMovements(startDate, endDate, hospitalId);
  }

  @Post('bulk-out')
  createBulkOut(@Body() data: any[]) {
    return this.movementsService.createBulkOut(data);
  }

  @Post('manual-adjustment')
  adjustStock(@Body() adjustment: ManualStockAdjustmentDto, @Req() req: any) {
    return this.movementsService.adjustStock(adjustment, {
      userId: Number(req.user.sub),
      roles: req.user.roles ?? [req.user.role],
    });
  }

  @Post('warehouse-transfer')
  transferBetweenHospitals(@Body() transfer: WarehouseTransferDto) {
    return this.movementsService.transferBetweenHospitals(transfer);
  }
}
