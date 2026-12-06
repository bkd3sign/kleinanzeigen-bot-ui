export interface Template {
  slug: string;
  name: string;
  description: string;
  locked_fields: string[];
  category?: string;
  file?: string;
  ad_data?: Record<string, unknown>;
}
