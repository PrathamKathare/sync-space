import type { PublicUserDTO, UserDTO } from '@syncspace/shared';
import type { User } from '../../lib/prisma.js';

export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
  color: true,
} as const;

type PublicUserRow = Pick<User, 'id' | 'name' | 'email' | 'avatarUrl' | 'color'>;

export function toPublicUser(u: PublicUserRow): PublicUserDTO;
export function toPublicUser(u: PublicUserRow | null | undefined): PublicUserDTO | null;
export function toPublicUser(u: PublicUserRow | null | undefined): PublicUserDTO | null {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, color: u.color };
}

export function toUserDTO(u: User): UserDTO {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    color: u.color,
    hasPassword: Boolean(u.passwordHash),
    createdAt: u.createdAt.toISOString(),
  };
}
