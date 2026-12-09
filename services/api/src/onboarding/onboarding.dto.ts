import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class UpdateOnboardingStepDto {
  @IsInt()
  @Min(1)
  @Max(15)
  step!: number;

  @IsOptional()
  @IsBoolean()
  completed?: boolean;
}

export class ResetDemoDataDto {
  @IsString()
  confirmReset!: string;
}
