import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ApiError } from '../http-error';

export const maxRecipeImageBytes = 5 * 1024 * 1024;
export const recipeImageContentTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const defaultImagesRoot = path.resolve(__dirname, '../../../foodhelp-web/public/images');

const extensionByContentType: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const formatByContentType: Record<string, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };

export async function saveRecipeImage(data: Buffer, contentType: string, imagesRoot = defaultImagesRoot): Promise<string> {
  const extension = extensionByContentType[contentType];
  if (!extension) throw new ApiError(422, 'VALIDATION_ERROR', 'La imagen debe ser JPG, PNG o WebP.');
  if (data.length === 0) throw new ApiError(422, 'VALIDATION_ERROR', 'La imagen está vacía.');
  if (data.length > maxRecipeImageBytes) throw new ApiError(422, 'VALIDATION_ERROR', 'La imagen supera 5 MB.');

  let format: string | undefined;
  try {
    ({ format } = await sharp(data).metadata());
  } catch {
    format = undefined;
  }
  if (format !== formatByContentType[contentType]) throw new ApiError(422, 'VALIDATION_ERROR', 'El archivo no es una imagen válida del tipo indicado.');

  const baseName = `recipe-${randomUUID()}`;
  const originalDirectory = path.join(imagesRoot, 'recipes');
  const thumbnailDirectory = path.join(imagesRoot, 'thumbnails', 'recipes');
  await mkdir(originalDirectory, { recursive: true });
  await mkdir(thumbnailDirectory, { recursive: true });
  await writeFile(path.join(originalDirectory, `${baseName}.${extension}`), data);
  await sharp(data).rotate().resize({ width: 76, height: 64, fit: 'cover' }).webp({ quality: 45, effort: 4 }).toFile(path.join(thumbnailDirectory, `${baseName}.webp`));
  return `/images/recipes/${baseName}.${extension}`;
}
