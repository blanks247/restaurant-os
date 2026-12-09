import { Injectable } from "@nestjs/common";
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import * as jwt from "jsonwebtoken";
import type { Server, Socket } from "socket.io";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import {
  PERMISSIONS,
  type AuthenticatedTenantUser,
} from "@restaurant-os/types";
import { StructuredLogger } from "../security/structured-logger.service";

export function outletRoom(tenantId: string, outletId: string): string {
  return `tenant:${tenantId}:outlet:${outletId}`;
}

export function stationRoom(
  tenantId: string,
  outletId: string,
  stationId: string,
): string {
  return `tenant:${tenantId}:outlet:${outletId}:station:${stationId}`;
}

@Injectable()
@WebSocketGateway({
  namespace: "/ws/kds",
  cors: {
    origin: true,
    credentials: true,
  },
})
export class KitchenGateway implements OnGatewayConnection {
  @WebSocketServer()
  server?: Server;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: StructuredLogger,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const authToken =
        (client.handshake.auth?.token as string | undefined) ??
        (typeof client.handshake.headers.authorization === "string" &&
        client.handshake.headers.authorization.startsWith("Bearer ")
          ? client.handshake.headers.authorization.slice("Bearer ".length).trim()
          : undefined);

      const secret = process.env.JWT_ACCESS_SECRET;
      if (!authToken || !secret) {
        client.emit("auth.error", { code: "MISSING_AUTH_TOKEN" });
        client.disconnect(true);
        return;
      }

      // Reject any client-supplied tenantId override attempt
      if (client.handshake.auth?.tenantId || client.handshake.query?.tenantId) {
        client.emit("auth.error", { code: "CLIENT_TENANT_OVERRIDE_FORBIDDEN" });
        client.disconnect(true);
        return;
      }

      const user = jwt.verify(authToken, secret) as AuthenticatedTenantUser;
      const outletId =
        (client.handshake.auth?.outletId as string | undefined) ??
        (typeof client.handshake.query?.outletId === "string"
          ? client.handshake.query.outletId
          : undefined);
      const stationId =
        (client.handshake.auth?.stationId as string | undefined) ??
        (typeof client.handshake.query?.stationId === "string"
          ? client.handshake.query.stationId
          : undefined);

      if (!user.tenantId || !outletId) {
        client.emit("auth.error", { code: "MISSING_OUTLET_CONTEXT" });
        client.disconnect(true);
        return;
      }

      const hasOutletAccess =
        user.isAllOutlets || user.allowedOutletIds.includes(outletId);
      const hasKdsOrPosPerm =
        user.permissions.includes(PERMISSIONS.KDS_VIEW) ||
        user.permissions.includes(PERMISSIONS.POS_ORDER_CREATE);

      if (!hasOutletAccess || !hasKdsOrPosPerm) {
        client.emit("auth.error", { code: "OUTLET_OR_PERMISSION_DENIED" });
        client.disconnect(true);
        return;
      }

      // Verify outlet genuinely belongs to the JWT's tenantId under PostgreSQL RLS
      const ownedOutlet = await withTenantContext(
        this.prisma,
        user.tenantId,
        async (tx) =>
          tx.outlet.findFirst({
            where: { id: outletId, tenantId: user.tenantId },
            select: { id: true },
          }),
      );

      if (!ownedOutlet) {
        client.emit("auth.error", { code: "OUTLET_OR_PERMISSION_DENIED" });
        client.disconnect(true);
        return;
      }

      // Join strictly server-derived tenant & outlet room
      await client.join(outletRoom(user.tenantId, outletId));
      if (stationId) {
        await client.join(stationRoom(user.tenantId, outletId, stationId));
      }

      client.emit("kds.connected", {
        outletId,
        stationId: stationId ?? null,
        serverTime: new Date().toISOString(),
      });
    } catch {
      client.emit("auth.error", { code: "INVALID_AUTH_TOKEN" });
      client.disconnect(true);
    }
  }

  emitKotCreated(
    tenantId: string,
    outletId: string,
    stationId: string | null,
    kot: unknown,
  ): void {
    if (!this.server) return;
    const envelope = {
      eventId: generateUuidV7(),
      serverTime: new Date().toISOString(),
      kot,
    };
    this.server.to(outletRoom(tenantId, outletId)).emit("kot.created", envelope);
    if (stationId) {
      this.server
        .to(stationRoom(tenantId, outletId, stationId))
        .emit("kot.station.created", envelope);
    }
  }

  emitKotUpdated(
    tenantId: string,
    outletId: string,
    stationId: string | null,
    kot: unknown,
  ): void {
    if (!this.server) return;
    const envelope = {
      eventId: generateUuidV7(),
      serverTime: new Date().toISOString(),
      kot,
    };
    this.server.to(outletRoom(tenantId, outletId)).emit("kot.updated", envelope);
    if (stationId) {
      this.server
        .to(stationRoom(tenantId, outletId, stationId))
        .emit("kot.station.updated", envelope);
    }
  }

  emitAvailabilityChanged(
    tenantId: string,
    outletId: string,
    payload: { productId: string; isAvailable: boolean },
  ): void {
    if (!this.server) return;
    this.server.to(outletRoom(tenantId, outletId)).emit("menu.availability_changed", {
      eventId: generateUuidV7(),
      serverTime: new Date().toISOString(),
      outletId,
      ...payload,
    });
    this.logger.log("ws.availability_broadcast", {
      tenantId,
      outletId,
      productId: payload.productId,
      isAvailable: payload.isAvailable,
    });
  }

  emitOnlineOrderEvent(
    tenantId: string,
    outletId: string,
    eventName: "online_order.created" | "online_order.updated",
    onlineOrder: unknown,
  ): void {
    if (!this.server) return;
    this.server.to(outletRoom(tenantId, outletId)).emit(eventName, {
      eventId: generateUuidV7(),
      serverTime: new Date().toISOString(),
      outletId,
      onlineOrder,
    });
  }
}
