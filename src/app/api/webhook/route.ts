import { builtInReceiver, receiveNotification } from "@/server/notifications/builtInReceiver";
export const dynamic = "force-dynamic";
export function POST( request: Request ) {
	return receiveNotification( request, builtInReceiver() );
}
