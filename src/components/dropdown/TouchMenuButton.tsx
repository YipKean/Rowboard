"use client";

import {
	useRef,
	type ComponentPropsWithRef,
	type ComponentType,
	type MouseEvent,
	type PointerEvent,
} from "react";

type ButtonProps = ComponentPropsWithRef<"button">;
type Props       = ButtonProps & { as?: "button" | ComponentType<ButtonProps>; onTap: () => void };

/** Used as a Radix trigger child so touch opens on the browser's completed click. */
export default function TouchMenuButton( {
	as: Button = "button",
	onTap,
	onPointerDown,
	onClick,
	...props
}: Props ) {
	const touch = useRef( false );

	function pointerDown( event: PointerEvent<HTMLButtonElement> ) {
		touch.current = event.pointerType === "touch";
		if ( !touch.current ) {
			onPointerDown?.( event );
		}
	}

	function click( event: MouseEvent<HTMLButtonElement> ) {
		const activate = touch.current || event.detail === 0;
		touch.current  = false;
		onClick?.( event );
		if ( activate && !event.defaultPrevented ) {
			onTap();
		}
	}

	return <Button { ...props } onPointerDown={ pointerDown } onClick={ click } />;
}
