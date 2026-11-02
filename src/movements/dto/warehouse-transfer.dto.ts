import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class WarehouseTransferItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.0001)
  quantity: number;

  @IsString()
  measure: string;

  @IsOptional()
  @IsString()
  observation?: string;
}

export class WarehouseTransferDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sourceHospitalId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  destinationHospitalId: number;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => WarehouseTransferItemDto)
  items: WarehouseTransferItemDto[];
}
