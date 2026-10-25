import { Type } from 'class-transformer';
import { IsInt, IsNumber, Min } from 'class-validator';

export class ManualStockAdjustmentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  hospitalId: number;

  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  targetQuantity: number;
}
