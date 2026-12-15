import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from "class-validator";

export class ClockInDto {
  @IsUUID()
  outletId!: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class ClockOutDto {
  @IsUUID()
  outletId!: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateLeaveRequestDto {
  @IsUUID()
  outletId!: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsIn(["CASUAL", "SICK", "EARNED", "UNPAID"])
  leaveType!: "CASUAL" | "SICK" | "EARNED" | "UNPAID";

  @IsDateString()
  fromDate!: string;

  @IsDateString()
  toDate!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class ReviewLeaveRequestDto {
  @IsIn(["APPROVED", "REJECTED"])
  status!: "APPROVED" | "REJECTED";

  @IsOptional()
  @IsString()
  reviewNotes?: string;
}

export class CreateShiftRosterDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  userId!: string;

  @IsDateString()
  shiftDate!: string;

  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  startTime!: string;

  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  endTime!: string;

  @IsString()
  @IsNotEmpty()
  roleLabel!: string;

  @IsOptional()
  @IsBoolean()
  isWeeklyOff?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateShiftRosterDto {
  @IsOptional()
  @IsDateString()
  shiftDate?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  startTime?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  endTime?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  roleLabel?: string;

  @IsOptional()
  @IsBoolean()
  isWeeklyOff?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateStaffTaskDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  assignedToUserId!: string;

  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(["LOW", "NORMAL", "HIGH"])
  priority?: "LOW" | "NORMAL" | "HIGH";

  @IsOptional()
  @IsDateString()
  dueAt?: string;
}

export class UpdateStaffTaskStatusDto {
  @IsIn(["TODO", "IN_PROGRESS", "DONE"])
  status!: "TODO" | "IN_PROGRESS" | "DONE";
}

export class UpdateStaffCompensationDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  hourlyRatePaise?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  monthlySalaryPaise?: string;
}
