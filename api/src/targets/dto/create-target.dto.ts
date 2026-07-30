import { IsNotEmpty, IsString, IsUrl } from 'class-validator';

export class CreateTargetDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsUrl({ require_tld: false })
  targetUrl: string;
}
