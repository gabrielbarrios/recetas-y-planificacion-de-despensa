import type { IngredientData } from '@despensa/types';
import { ingredientDataSchema } from '@despensa/validation';
import type { IngredientEntry, LocalIngredient } from '../local/records';
import { CatalogRepository } from './catalog-repository';
import type { SyncedRepositoryOptions } from './synced-repository';

export type IngredientOption = IngredientEntry & { aliases: string[] };

/** Ingredients: the global catalog plus the ones the user added (DATABASE.md "ingredient"). */
export class IngredientsRepository extends CatalogRepository<
  IngredientData,
  LocalIngredient,
  IngredientOption
> {
  constructor(options: Omit<SyncedRepositoryOptions, 'entity'>) {
    super({ ...options, entity: 'ingredient' });
  }

  protected toEntry(row: LocalIngredient): IngredientOption {
    const synonyms = row.synonyms ?? [];
    return { uid: row.uid, name: row.name, synonyms, scope: row.scope, aliases: synonyms };
  }

  protected parseNew(name: string): IngredientData {
    return ingredientDataSchema.parse({ name });
  }
}
