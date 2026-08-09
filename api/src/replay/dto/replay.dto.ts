import { IsArray, IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';

export class ReplayDto {
  /**
   * Send the stored request even though redaction has already replaced part
   * of it. Off by default: replaying `[redacted]` where a token used to be
   * produces a 401 that says nothing about the target.
   */
  @IsOptional()
  @IsBoolean()
  allowRedacted?: boolean;

  /** Record the replay as its own trace, so it shows up in the feed. */
  @IsOptional()
  @IsBoolean()
  record?: boolean;

  /** Differences that are noise for this call, in the REDACT_PATHS grammar. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ignorePaths?: string[];

  /** Headers for the replay — where the credential the stored trace lacks goes. */
  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;
}
