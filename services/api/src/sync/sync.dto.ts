import {
  IsArray,
  IsObject,
  IsString,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import type { OfflineSyncEventType } from "@restaurant-os/types";

export class SyncEventDto {
  @IsString()
  @MinLength(6)
  idempotencyKey!: string;

  @IsString()
  @MinLength(2)
  terminalCode!: string;

  @IsString()
  outletId!: string;

  @IsString()
  eventType!: OfflineSyncEventType;

  @IsString()
  clientTimestamp!: string;

  @IsObject()
  payload!: Record<string, unknown>;
}

export class SyncPushDto {
  @IsString()
  @MinLength(2)
  terminalCode!: string;

  @IsString()
  outletId!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncEventDto)
  events!: SyncEventDto[];
}
