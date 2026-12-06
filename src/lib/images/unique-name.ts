import { isMarkedNormalized, markNormalized } from '@/lib/images/normalized-mark';

/**
 * Return `file` under a name not in `used` (`photo.jpg` → `photo_2.jpg`) and add the final name to `used`.
 * Different sources map to one name after normalizing (photo.png + photo.jpg → photo.jpg); uploads are
 * stored by name, so a collision would overwrite one photo.
 */
export function withUniqueName(file: File, used: Set<string>): File {
  let name = file.name;
  if (used.has(name)) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let counter = 2;
    while (used.has(`${base}_${counter}${ext}`)) counter++;
    name = `${base}_${counter}${ext}`;
  }
  used.add(name);
  if (name === file.name) return file;
  const renamed = new File([file], name, { type: file.type, lastModified: file.lastModified });
  // A rename must not cost a second JPEG pass later: the copy is as converted as the original.
  if (isMarkedNormalized(file)) markNormalized(renamed);
  return renamed;
}
