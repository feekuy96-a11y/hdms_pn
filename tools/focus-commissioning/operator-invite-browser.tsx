// Browser-only fixture renders the exact app page, not a copy of its grant parsing.
import { createRoot } from "react-dom/client";
import FocusInvitePage from "../../app/admin/focus/page";
createRoot(document.querySelector("#focus-fixture")!).render(<FocusInvitePage />);
