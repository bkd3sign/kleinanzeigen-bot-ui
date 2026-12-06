import { ApiError } from '@/lib/security/validation';

/** Parse a request's JSON body; an unparseable body is the client's error (400), not a server fault. Callers validate the shape. */
export async function readJsonBody(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new ApiError(400, 'Ungültiger Anfragetext');
    throw error;
  }
}
