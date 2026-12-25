import { readNotifications } from "@/features/notifications/server/notificationsReader";
export const dynamic = "force-dynamic";
export function GET( request: Request ) {
	return readNotifications( request, "list" );
}
