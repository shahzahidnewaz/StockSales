import { UserRole } from '@prisma/client';

export interface AuthenticatedUser {
  id: bigint;
  username: string;
  fullName: string;
  role: UserRole;
  mustResetPw: boolean;
}
