import { z } from 'zod';
import { syncedResourceSchema, writeEnvelopeSchema } from './sync';
import { collapseLine as collapse } from './text';

export const storeDataSchema = z.object({
  name: z
    .string({ error: 'Escribe el nombre de la tienda.' })
    .transform(collapse)
    .pipe(
      z
        .string()
        .min(1, 'Escribe el nombre de la tienda.')
        .max(60, 'El nombre debe tener máximo 60 caracteres.'),
    ),
  description: z
    .string({ error: 'La descripción debe ser un texto.' })
    .transform(collapse)
    .pipe(z.string().max(200, 'La descripción debe tener máximo 200 caracteres.'))
    .nullish()
    .transform((value) => (value ? value : null)),
});

export const storeWriteSchema = writeEnvelopeSchema(storeDataSchema);

export const storeSchema = syncedResourceSchema.extend({
  name: z.string(),
  description: z.string().nullable(),
});
