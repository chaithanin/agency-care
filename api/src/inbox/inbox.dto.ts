import { ArrayMaxSize, IsArray, IsOptional, IsString } from 'class-validator';
import { CreateTaskDto } from '../task/dto/task.dto';

/** The ordinary task form, and the messages it is made from. None = the whole chat. */
export class InboxTaskDto extends CreateTaskDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50, { message: 'Choose at most 50 messages' })
  @IsString({ each: true })
  messageIds?: string[];
}
