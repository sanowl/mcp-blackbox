import { IsBoolean } from 'class-validator';

export class UpdateTraceDto {
  @IsBoolean()
  pinned: boolean;
}
