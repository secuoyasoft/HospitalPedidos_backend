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

@Controller('movements')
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
  @UseGuards(AuthGuard('jwt'))
  adjustStock(@Body() adjustment: ManualStockAdjustmentDto, @Req() req: any) {
    return this.movementsService.adjustStock(adjustment, {
      userId: Number(req.user.sub),
      role: req.user.role,
    });
  }

  @Post('warehouse-transfer')
  @UseGuards(AuthGuard('jwt'))
  transferBetweenHospitals(@Body() transfer: WarehouseTransferDto) {
    return this.movementsService.transferBetweenHospitals(transfer);
  }
}
