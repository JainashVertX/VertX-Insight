import type { RelationCategory } from './types';
import { RELATION_CATEGORIES } from './types';

export const relLabel = (c: RelationCategory) => (c === 'beheerst' ? 'Beheerst door' : (RELATION_CATEGORIES[c]?.label ?? c));
