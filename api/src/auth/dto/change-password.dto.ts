import { IsString, MaxLength } from 'class-validator';

/** Changing one's own password (auth/password.rules.ts has the rules for the new one). */
export class ChangePasswordDto {
  @IsString()
  @MaxLength(200)
  currentPassword!: string;

  @IsString()
  @MaxLength(200)
  newPassword!: string;
}
