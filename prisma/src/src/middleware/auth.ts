import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export type UserRole =
  | "CUSTOMER"
  | "RESTAURANT"
  | "RIDER"
  | "ADMIN";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: UserRole;
  };
}

const JWT_SECRET = process.env.JWT_SECRET;

export function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!JWT_SECRET) {
    return res.status(500).json({
      success: false,
      error: {
        code: "CONFIGURATION_ERROR",
        message: "Authentication is not configured"
      }
    });
  }

  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication token required"
      }
    });
  }

  const token = header.substring(7);

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      sub: string;
      role: UserRole;
    };

    if (!decoded.sub || !decoded.role) {
      throw new Error("Invalid token payload");
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role
    };

    next();
  } catch {
    return res.status(401).json({
      success: false,
      error: {
        code: "INVALID_TOKEN",
        message: "Invalid or expired authentication token"
      }
    });
  }
}

export function authorize(...roles: UserRole[]) {
  return (
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Please authenticate first"
        }
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "You do not have permission"
        }
      });
    }

    next();
  };
}
