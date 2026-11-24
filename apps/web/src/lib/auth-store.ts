'use client';
import { create } from 'zustand';
import type { AuthResponse, UserDTO } from '@syncspace/shared';
import { api, refreshSession, setAccessToken } from './api';
import { disconnectSocket } from './socket';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  status: Status;
  user: UserDTO | null;
  bootstrap: () => Promise<void>;
  setSession: (res: AuthResponse) => void;
  setUser: (user: UserDTO) => void;
  logout: () => Promise<void>;
  clear: () => void;
}

let bootstrapping: Promise<void> | null = null;

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  bootstrap: () => {
    if (get().status === 'authenticated') return Promise.resolve();
    bootstrapping ??= (async () => {
      const res = await refreshSession();
      if (res) set({ status: 'authenticated', user: res.user });
      else set({ status: 'anonymous', user: null });
      bootstrapping = null;
    })();
    return bootstrapping;
  },
  setSession: (res) => {
    setAccessToken(res.accessToken);
    set({ status: 'authenticated', user: res.user });
  },
  setUser: (user) => set({ user }),
  logout: async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-syncspace-csrf': '1' },
      });
    } finally {
      get().clear();
    }
  },
  clear: () => {
    setAccessToken(null);
    disconnectSocket();
    set({ status: 'anonymous', user: null });
  },
}));

export async function login(email: string, password: string): Promise<void> {
  useAuth.getState().setSession(await api<AuthResponse>('/auth/login', { body: { email, password } }));
}

export async function register(name: string, email: string, password: string): Promise<void> {
  useAuth
    .getState()
    .setSession(await api<AuthResponse>('/auth/register', { body: { name, email, password } }));
}
