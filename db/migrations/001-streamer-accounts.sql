CREATE TABLE IF NOT EXISTS streamer_accounts (
    id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
    display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 100),
    avatar bytea,
    avatar_type text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        (avatar IS NULL AND avatar_type IS NULL)
        OR (
            avatar IS NOT NULL
            AND avatar_type IS NOT NULL
            AND avatar_type IN ('image/png', 'image/jpeg', 'image/webp')
            AND octet_length(avatar) BETWEEN 1 AND 1048576
        )
    )
);
