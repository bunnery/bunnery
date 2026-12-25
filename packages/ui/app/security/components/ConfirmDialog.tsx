/** The kit's yes/no dialog, its failure recognised as this app's `ApiError` and worded by its code. */
import type { ConfirmDialogProps as KitConfirmDialogProps } from "../../kit/components/ConfirmDialog";
import { ConfirmDialog as KitConfirmDialog } from "../../kit/components/ConfirmDialog";
import { isApiError } from "../api/errors";
import { useDescribeSecurityProblems } from "../problemWords";

/** Props of {@link ConfirmDialog}. */
export type ConfirmDialogProps = Omit<
  KitConfirmDialogProps,
  "isApiError" | "describe"
>;

/** Asks before an action, and shows its failure inline. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <KitConfirmDialog
      {...props}
      isApiError={isApiError}
      describe={useDescribeSecurityProblems()}
    />
  );
}
