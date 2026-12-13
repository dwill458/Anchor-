/**
 * Anchor App - Orders API Routes
 *
 * Handles physical manifestation (merchandise) orders
 */

import { NextFunction, Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, authMiddleware } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { rasterizeSVG } from '../../utils/svgRasterizer';
import { isSafeSvg } from '../../utils/svgSafety';
import { uploadImageAssetFromBuffer } from '../../services/StorageService';
import {
  createPrintfulOrder,
  isPrintfulOrderCreationEnabled,
  resolvePrintfulVariantId,
} from '../../services/PrintfulService';

const router = Router();

// Zod validation schemas
const ShippingInfoSchema = z
  .union([
    z.object({
      name: z.string().min(1).max(100),
      email: z.string().email().optional(),
      addressLine1: z.string().min(1).max(100),
      addressLine2: z.string().max(100).optional().nullable(),
      city: z.string().min(1).max(100),
      state: z.string().min(1).max(100),
      postalCode: z.string().min(1).max(20),
      country: z.string().min(2).max(10),
    }),
    z.object({
      name: z.string().min(1).max(100),
      email: z.string().email().optional(),
      address: z.string().min(1).max(100),
      addressLine2: z.string().max(100).optional().nullable(),
      city: z.string().min(1).max(100),
      state: z.string().min(1).max(100),
      zip: z.string().min(1).max(20),
      country: z.string().min(2).max(10).optional(),
    }),
  ])
  .transform(value => {
    if ('addressLine1' in value) {
      return value;
    }

    return {
      name: value.name,
      email: value.email,
      addressLine1: value.address,
      addressLine2: value.addressLine2 ?? null,
      city: value.city,
      state: value.state,
      postalCode: value.zip,
      country: value.country ?? 'US',
    };
  });

const CreateOrderSchema = z.object({
  anchorId: z.string().min(1),
  sigilSvg: z
    .string()
    .min(1)
    .refine(isSafeSvg, {
      message: 'SVG contains disallowed content (scripts, event handlers, or external URLs)',
    })
    .optional(),
  productType: z.enum(['print', 'phone-case', 'desk-mat']),
  size: z.string().min(1).max(50).optional(),
  color: z.string().min(1).max(50).optional(),
  shippingInfo: ShippingInfoSchema,
});

// All order routes require authentication
router.use(authMiddleware);

/**
 * POST /api/orders
 *
 * Create a new order for physical anchor manifestation
 */
router.post('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!env.ENABLE_MERCH) {
      throw new AppError('Merchandise ordering is currently disabled', 403, 'FEATURE_DISABLED');
    }

    if (!req.user) {
      throw new AppError('User not authenticated', 401, 'UNAUTHORIZED');
    }

    // Validation using Zod
    const validationResult = CreateOrderSchema.safeParse(req.body);
    if (!validationResult.success) {
      const message = validationResult.error.errors
        .map(e => `${e.path.join('.')}: ${e.message}`)
        .join(', ');
      throw new AppError(`Validation error: ${message}`, 400, 'VALIDATION_ERROR');
    }

    const { anchorId, sigilSvg, productType, size, color, shippingInfo } = validationResult.data;
    if (isPrintfulOrderCreationEnabled()) {
      resolvePrintfulVariantId(productType, size, color);
    }

    // Get user from database
    const user = await prisma.user.findUnique({
      where: { authUid: req.user.uid },
    });

    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // Verify anchor ownership
    const anchor = await prisma.anchor.findFirst({
      where: {
        id: anchorId,
        userId: user.id,
      },
    });

    if (!anchor) {
      throw new AppError('Anchor not found', 404, 'ANCHOR_NOT_FOUND');
    }

    const sourceSvg = sigilSvg || anchor.reinforcedSigilSvg || anchor.baseSigilSvg;
    if (!sourceSvg) {
      throw new AppError('Anchor artwork is missing', 400, 'ANCHOR_ARTWORK_MISSING');
    }

    const rasterizedArtwork = await rasterizeSVG(sourceSvg, {
      width: 2048,
      height: 2048,
      backgroundColor: 'transparent',
      strokeColor: '#000000',
      enhanceEdges: false,
      strokeMultiplier: 1.25,
      padding: 0.08,
    });

    const anchorImageAsset = await uploadImageAssetFromBuffer(
      rasterizedArtwork.buffer,
      user.id,
      anchorId,
      0,
      { signedUrlExpiresIn: 7 * 24 * 60 * 60 }
    );
    const anchorImageUrl = anchorImageAsset.url;

    // Calculate pricing (placeholder - would integrate with Printful API)
    const pricing = calculatePricing(productType);

    // Create local order before sending to Printful so external_id is stable.
    const order = await prisma.order.create({
      data: {
        userId: user.id,
        productType,
        productVariant: `${size} - ${color}`,
        quantity: 1,
        anchorImageUrl,
        subtotalCents: pricing.subtotal,
        shippingCents: pricing.shipping,
        taxCents: pricing.tax,
        totalCents: pricing.total,
        currency: 'USD',
        shippingName: shippingInfo.name,
        shippingAddress: shippingInfo,
        status: 'pending',
      },
    });

    let responseOrder = order;
    if (isPrintfulOrderCreationEnabled()) {
      const printfulOrder = await createPrintfulOrder({
        externalId: order.id,
        productType,
        size,
        color,
        quantity: 1,
        artworkUrl: anchorImageAsset.externalUrl,
        shippingInfo,
      });

      responseOrder = await prisma.order.update({
        where: { id: order.id },
        data: {
          printfulOrderId: printfulOrder.id,
          status: env.PRINTFUL_CONFIRM_ORDERS ? 'processing' : 'pending',
        },
      });
    }

    res.status(201).json({
      success: true,
      data: responseOrder,
    });
  } catch (error) {
    return next(
      error instanceof AppError
        ? error
        : new AppError('Failed to create order', 500, 'CREATE_ERROR')
    );
  }
});

/**
 * GET /api/orders
 *
 * Get all orders for authenticated user
 */
router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) {
      throw new AppError('User not authenticated', 401, 'UNAUTHORIZED');
    }

    const user = await prisma.user.findUnique({
      where: { authUid: req.user.uid },
    });

    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const orders = await prisma.order.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      success: true,
      data: orders,
    });
  } catch (error) {
    return next(
      error instanceof AppError ? error : new AppError('Failed to fetch orders', 500, 'FETCH_ERROR')
    );
  }
});

/**
 * Helper function to calculate pricing
 * In production, this would integrate with Printful or similar API
 */
function calculatePricing(productType: string): {
  subtotal: number;
  shipping: number;
  tax: number;
  total: number;
} {
  const pricing: Record<string, { subtotal: number; shipping: number; tax: number }> = {
    print: { subtotal: 3500, shipping: 800, tax: 250 },
    'phone-case': { subtotal: 2800, shipping: 600, tax: 200 },
    'desk-mat': { subtotal: 4500, shipping: 900, tax: 350 },
  };

  const p = pricing[productType] || pricing['print'];
  return {
    ...p,
    total: p.subtotal + p.shipping + p.tax,
  };
}

export default router;
