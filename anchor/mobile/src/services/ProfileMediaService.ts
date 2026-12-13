import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import { Image } from 'react-native';

import { logger } from '@/utils/logger';

const PROFILE_MEDIA_DIR = `${FileSystem.documentDirectory ?? ''}profile-media/`;
const PROFILE_PHOTO_MAX_EDGE = 1024;

function readImageDimensions(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { width: number; height: number } | null) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const maybePromise = Image.getSize(
        uri,
        (width, height) => finish({ width, height }),
        (error) => {
          logger.warn('[ProfileMediaService] Could not read image dimensions before resize', error);
          finish(null);
        },
      ) as unknown as Promise<{ width: number; height: number }> | undefined;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then((result) =>
            finish(result && typeof result.width === 'number' && typeof result.height === 'number' ? result : null),
          )
          .catch((error) => {
            logger.warn('[ProfileMediaService] Could not read image dimensions before resize', error);
            finish(null);
          });
      }
    } catch (error) {
      logger.warn('[ProfileMediaService] Could not read image dimensions before resize', error);
      finish(null);
    }
  });
}

export async function prepareProfilePhotoUpload(uri: string) {
  const dimensions = await readImageDimensions(uri);
  const actions: ImageManipulator.Action[] = dimensions
    ? Math.max(dimensions.width, dimensions.height) > PROFILE_PHOTO_MAX_EDGE
      ? [{ resize: dimensions.width >= dimensions.height ? { width: PROFILE_PHOTO_MAX_EDGE } : { height: PROFILE_PHOTO_MAX_EDGE } }]
      : []
    : [{ resize: { width: PROFILE_PHOTO_MAX_EDGE } }];
  const photo = await ImageManipulator.manipulateAsync(uri, actions, {
    format: ImageManipulator.SaveFormat.JPEG,
    compress: 0.85,
    base64: true,
  });
  if (photo.uri !== uri) {
    await FileSystem.deleteAsync(photo.uri, { idempotent: true }).catch(() => undefined);
  }
  if (!photo.base64) throw new Error('Profile photo could not be prepared');
  return {
    profilePictureBase64: `data:image/jpeg;base64,${photo.base64}`,
    profilePictureMimeType: 'image/jpeg' as const,
  };
}

function stripQuery(uri: string): string {
  return uri.split('?')[0] ?? uri;
}

function getExtension(uri: string): string {
  const cleaned = stripQuery(uri);
  const dotIndex = cleaned.lastIndexOf('.');
  if (dotIndex < 0) {
    return '.jpg';
  }

  const extension = cleaned.slice(dotIndex).toLowerCase();
  return extension.length <= 6 ? extension : '.jpg';
}

function isManagedProfilePhoto(uri: string | null | undefined): boolean {
  return Boolean(uri && PROFILE_MEDIA_DIR && uri.startsWith(PROFILE_MEDIA_DIR));
}

async function ensureProfileMediaDirectory(): Promise<void> {
  if (!PROFILE_MEDIA_DIR) {
    return;
  }

  const existing = await FileSystem.getInfoAsync(PROFILE_MEDIA_DIR);
  if (!existing.exists) {
    await FileSystem.makeDirectoryAsync(PROFILE_MEDIA_DIR, { intermediates: true });
  }
}

export async function persistProfilePhoto(params: {
  userId: string;
  photoUri: string | null;
  previousPhotoUri?: string | null;
}): Promise<string | null> {
  const { userId, photoUri, previousPhotoUri } = params;

  try {
    await ensureProfileMediaDirectory();

    if (previousPhotoUri && previousPhotoUri !== photoUri && isManagedProfilePhoto(previousPhotoUri)) {
      await FileSystem.deleteAsync(previousPhotoUri, { idempotent: true });
    }

    if (!photoUri) {
      return null;
    }

    if (isManagedProfilePhoto(photoUri)) {
      return photoUri;
    }

    const nextUri = `${PROFILE_MEDIA_DIR}${userId}-${Date.now()}${getExtension(photoUri)}`;
    if (photoUri.startsWith('http://') || photoUri.startsWith('https://')) {
      await FileSystem.downloadAsync(photoUri, nextUri);
    } else {
      await FileSystem.copyAsync({
        from: photoUri,
        to: nextUri,
      });
    }

    return nextUri;
  } catch (error) {
    logger.warn('[ProfileMediaService] Failed to persist profile photo locally', error);
    return photoUri;
  }
}
