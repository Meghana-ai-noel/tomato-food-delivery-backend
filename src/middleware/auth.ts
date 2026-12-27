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

export function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    return res.status(500).json({
      success: false,
      error: {
        code: "CONFIGURATION_ERROR",
        message: "JWT secret is missing"
      }
    });
  }

  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication token required"
      }
    });
  }

  try {
    const decoded = jwt.verify(
      header.substring(7),
      secret
    ) as jwt.JwtPayload;

    if (
      typeof decoded.sub !== "string" ||
      !["CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"].includes(decoded.role)
    ) {
      throw new Error("Invalid token");
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role as UserRole
    };

    next();
  } catch {
    return res.status(401).json({
      success: false,
      error: {
        code: "INVALID_TOKEN",
        message: "Invalid or expired token"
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
          message: "Please authenticate"
        }
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Insufficient permissions"
        }
      });
    }

    next();
  };
}
