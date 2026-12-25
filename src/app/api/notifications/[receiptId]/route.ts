import { readNotifications } from "@/features/notifications/server/notificationsReader";
export const dynamic = "force-dynamic";
export async function GET( request: Request, context: { params: Promise<{ receiptId: string }> } ) {
	return readNotifications( request, "detail", ( await context.params ).receiptId );
}
