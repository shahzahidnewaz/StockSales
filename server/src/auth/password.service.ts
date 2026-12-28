import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash, verify } from '@node-rs/argon2';

@Injectable()
export class PasswordService {
  constructor(private readonly config: ConfigService) {}

  private get options() {
    return {
      memoryCost: this.config.get<number>('ARGON2_MEMORY_KIB', 19456),
      timeCost: this.config.get<number>('ARGON2_ITERATIONS', 2),
      parallelism: this.config.get<number>('ARGON2_PARALLELISM', 1),
    };
  }

  hash(plain: string): Promise<string> {
    return hash(plain, this.options);
  }

  verify(digest: string, plain: string): Promise<boolean> {
    return verify(digest, plain).catch(() => false);
  }
}
