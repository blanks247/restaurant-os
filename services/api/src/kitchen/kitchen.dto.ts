import { IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from "class-validator";

export class UpdateKotStatusDto {
  @IsIn(["ACCEPTED", "PREPARING", "READY", "SERVED", "CANCELLED"])
  status!: "ACCEPTED" | "PREPARING" | "READY" | "SERVED" | "CANCELLED";

  @IsOptional()
  @IsString()
  @MinLength(6)
  idempotencyKey?: string;
}

export class UpdateKotPriorityDto {
  @IsInt()
  @Min(0)
  @Max(2)
  priority!: number;
}

export class UpdateKotItemStatusDto {
  @IsIn(["PREPARING", "READY", "CANCELLED"])
  status!: "PREPARING" | "READY" | "CANCELLED";

  @IsOptional()
  @IsString()
  @MinLength(6)
  idempotencyKey?: string;
}
