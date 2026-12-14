import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from "class-validator";

export class AskAiAssistantDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(600)
  question!: string;

  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;

  @IsOptional()
  @IsIn(["en-IN", "hi-IN", "te-IN"])
  locale?: "en-IN" | "hi-IN" | "te-IN";

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
