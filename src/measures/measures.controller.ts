import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Enum_Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MeasuresService } from './measures.service';
import { CreateMeasureDto } from './dto/create-measure.dto';
import { UpdateMeasureDto } from './dto/update-measure.dto';

@Controller('measures')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(Enum_Role.ADMINISTRATOR)
export class MeasuresController {
  constructor(private readonly measuresService: MeasuresService) {}

  @Post()
  create(@Body() createMeasureDto: CreateMeasureDto) {
    return this.measuresService.create(createMeasureDto);
  }

  @Get()
  @Roles(Enum_Role.ADMINISTRATOR, Enum_Role.ORDER_USER, Enum_Role.PURCHASE_USER)
  findAll() {
    return this.measuresService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.measuresService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateMeasureDto: UpdateMeasureDto) {
    return this.measuresService.update(+id, updateMeasureDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.measuresService.remove(+id);
  }
}
