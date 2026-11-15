import type { ActionFunctionArgs } from "react-router";
import { logout } from "../ops.server";

export const action = ({ request }: ActionFunctionArgs) => logout(request);
export const loader = action;
