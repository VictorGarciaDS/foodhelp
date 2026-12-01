import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveRecipeImage } from './recipe-images';

let imagesRoot: string;

beforeEach(async () => {
  imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'foodhelp-images-'));
});

afterEach(async () => {
  await rm(imagesRoot, { recursive: true, force: true });
});

describe('saveRecipeImage', () => {
  it('stores the original and a 76x64 WebP thumbnail for a valid PNG', async () => {
    const png = await sharp({ create: { width: 200, height: 120, channels: 3, background: '#c33' } }).png().toBuffer();

    const imageUrl = await saveRecipeImage(png, 'image/png', imagesRoot);

    expect(imageUrl).toMatch(/^\/images\/recipes\/recipe-[\w-]+\.png$/);
    const originalName = path.basename(imageUrl);
    expect((await stat(path.join(imagesRoot, 'recipes', originalName))).size).toBe(png.length);
    const thumbnailBytes = await readFile(path.join(imagesRoot, 'thumbnails', 'recipes', originalName.replace(/\.png$/, '.webp')));
    const thumbnail = await sharp(thumbnailBytes).metadata();
    expect({ format: thumbnail.format, width: thumbnail.width, height: thumbnail.height }).toEqual({ format: 'webp', width: 76, height: 64 });
  });

  it('rejects unsupported types, empty files, and bytes that are not an image of the declared type', async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer();

    await expect(saveRecipeImage(png, 'image/gif', imagesRoot)).rejects.toMatchObject({ status: 422 });
    await expect(saveRecipeImage(Buffer.alloc(0), 'image/png', imagesRoot)).rejects.toMatchObject({ status: 422 });
    await expect(saveRecipeImage(png, 'image/jpeg', imagesRoot)).rejects.toMatchObject({ status: 422 });
    expect(await readdir(imagesRoot)).toEqual([]);
  });
});
