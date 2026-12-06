import { describe, it, expect } from 'vitest';
import { readJsonBody } from '../request-body';
import { handleApiError } from '../error-handler';
import { ApiError } from '@/lib/security/validation';

const post = (body: string) => new Request('http://localhost', { method: 'POST', body });

describe('readJsonBody', () => {
  it('returns the parsed body', async () => {
    expect(await readJsonBody(post('{"a":1}'))).toEqual({ a: 1 });
  });

  it('turns an unparseable body into a 400 ApiError', async () => {
    const error = await readJsonBody(post('{nope')).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(400);
    const res = handleApiError(error);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ detail: 'Ungültiger Anfragetext' });
  });
});
