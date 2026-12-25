import { CSS } from "@dnd-kit/utilities";

export function sortableStyle(
	transform: Parameters<typeof CSS.Transform.toString>[0],
	transition: string | undefined
) {
	return { transform: CSS.Transform.toString( transform ), transition };
}
