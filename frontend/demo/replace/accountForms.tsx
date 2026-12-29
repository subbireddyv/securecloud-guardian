import type { ComponentType } from "react";

import type { Session } from "../../src/api";
import { ChangePasswordForm as RealPasswordForm } from "../../src/components/ChangePasswordForm";
import { ContactForm as RealContactForm } from "../../src/components/ContactForm";
import { DeleteAccount as RealDeleteAccount } from "../../src/components/DeleteAccount";
import { NameForm as RealNameForm } from "../../src/components/NameForm";
import { RecoveryCodeForm as RealRecoveryCodeForm } from "../../src/components/RecoveryCodeForm";
import { server } from "../demo";

/** Everybody uses the demo admin, so its account cannot be changed. The server part checks it too. */
function notForDemoAdmin<Props extends { session: Session }>(Form: ComponentType<Props>) {
  return function DemoForm(props: Props) {
    if (props.session.userId !== server.data.adminId) return <Form {...props} />;
    return <p>This account is the same for every visitor of the demo, so it cannot be changed.</p>;
  };
}

export const ChangePasswordForm = notForDemoAdmin(RealPasswordForm);
export const ContactForm = notForDemoAdmin(RealContactForm);
export const DeleteAccount = notForDemoAdmin(RealDeleteAccount);
export const NameForm = notForDemoAdmin(RealNameForm);
export const RecoveryCodeForm = notForDemoAdmin(RealRecoveryCodeForm);
