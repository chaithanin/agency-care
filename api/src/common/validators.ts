import { ValidationOptions, registerDecorator } from 'class-validator';

/**
 * Small validators shared by the request shapes (owner, 2026-09-29 — #13.3).
 *
 * The global ValidationPipe rejects any field a shape doesn't declare, so a shape must list every
 * field the web actually sends. "Required" is usually left to the service: several services answer
 * a missing field with their own message (e.g. People's `missing` list that highlights form fields),
 * and a generic 400 from here would take that away.
 */

/** A flat object whose values are all true/false — e.g. a staff member's permissions. */
export function IsBooleanRecord(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isBooleanRecord',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be an object of true/false values`, ...options },
      validator: {
        validate: (v: unknown) =>
          !!v && typeof v === 'object' && !Array.isArray(v) &&
          Object.values(v as Record<string, unknown>).every((x) => typeof x === 'boolean'),
      },
    });
}

/** A string, or null to clear the field (the web sends null to unset a picker). */
export function IsStringOrNull(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isStringOrNull',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be text`, ...options },
      validator: { validate: (v: unknown) => v === null || typeof v === 'string' },
    });
}

/** A number, or a string that is one ("3") — some forms send numbers as text. */
export function IsNumberLike(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isNumberLike',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a number`, ...options },
      validator: {
        validate: (v: unknown) =>
          (typeof v === 'number' && Number.isFinite(v)) ||
          (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))),
      },
    });
}

/** A date the web sends as ISO text ("2026-09-29T10:30"), or '' / null to clear it. */
export function IsDateOrEmpty(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isDateOrEmpty',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a date`, ...options },
      validator: {
        validate: (v: unknown) =>
          v === null || v === '' ||
          (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v) &&
            !Number.isNaN(new Date(v).getTime())),
      },
    });
}

/**
 * Uploaded files as the upload endpoints return them: [{ url, name? }]. Other keys are tolerated —
 * an edit form sends back what was saved before, and an older record may carry more than url/name;
 * refusing it would make that record impossible to edit.
 */
export function IsAttachmentList(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isAttachmentList',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a list of files, each with a url`, ...options },
      validator: {
        validate: (v: unknown) =>
          Array.isArray(v) && v.every((a) =>
            !!a && typeof a === 'object' && typeof (a as any).url === 'string' &&
            ((a as any).name === undefined || (a as any).name === null || typeof (a as any).name === 'string')),
      },
    });
}
