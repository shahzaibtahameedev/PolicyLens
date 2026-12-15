import { createAdminClient } from "@supabase/server/core";
import { POLICYLENS_SCHEMA } from "../utils/constants.js";

// The server is the only caller and RLS is off for now, so one secret-key client is
// shared by every repository. It reads SUPABASE_URL and SUPABASE_SECRET_KEY from the env.
export const supabaseAdmin = createAdminClient({
    supabaseOptions: {
        db: { schema: POLICYLENS_SCHEMA },
    },
});
