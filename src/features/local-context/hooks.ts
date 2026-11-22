import { useQuery } from '@tanstack/react-query';
import type { CatalogEntryView, LocalContextResponse, MemberView } from '../../../shared/core';
import { api } from '../../lib/api';

export function useLocalContext() {
  return useQuery({ queryKey: ['local-context'], queryFn: () => api<LocalContextResponse>('/api/local-context') });
}

export function useMembers() {
  return useQuery({ queryKey: ['members'], queryFn: () => api<MemberView[]>('/api/members') });
}

export function useCatalog() {
  return useQuery({ queryKey: ['catalog'], queryFn: () => api<CatalogEntryView[]>('/api/catalog') });
}

