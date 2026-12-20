import { useSyncExternalStore } from 'react';
import type { Entity } from './domain/types';

/** The address after the #, so links, the back button and a reload all work offline. */
export type Route =
  | { page: 'requests' | 'supplies' | 'map' | 'conflicts' | 'rejected' }
  | { page: 'conflict'; id: string }
  | { page: 'history'; entity: Entity; id: string };

export const conflictLink = (id: string) => `#conflicts/${id}`;
export const historyLink = (entity: Entity, id: string) => `#history/${entity}/${id}`;

export function parseRoute(hash: string): Route {
  const [page, first, second] = hash.replace(/^#/, '').split('/');
  if (page === 'conflicts' && first) return { page: 'conflict', id: first };
  if (page === 'history' && (first === 'request' || first === 'supply') && second) {
    return { page: 'history', entity: first, id: second };
  }
  if (page === 'supplies' || page === 'map' || page === 'conflicts' || page === 'rejected') {
    return { page };
  }
  return { page: 'requests' };
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
}

function subscribe(listener: () => void): () => void {
  const onChange = () => {
    window.scrollTo(0, 0);
    listener();
  };
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
