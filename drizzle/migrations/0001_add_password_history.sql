CREATE TABLE public.password_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  iterations INTEGER NOT NULL CHECK (iterations > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT ALL ON TABLE public.password_history TO service_role;
ALTER TABLE public.password_history ENABLE ROW LEVEL SECURITY;
CREATE INDEX password_history_user_created_idx ON public.password_history (user_id, created_at DESC, id DESC);