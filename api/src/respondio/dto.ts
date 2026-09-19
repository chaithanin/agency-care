import { IsOptional, IsString } from 'class-validator';

export class LinkContactDto {
  @IsOptional() @IsString() customerLeadId?: string;
  @IsOptional() @IsString() agencyId?: string;
}
