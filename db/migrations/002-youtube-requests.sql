DO $$
BEGIN
    CREATE TABLE IF NOT EXISTS streamer_youtube_requests (
        id uuid PRIMARY KEY,
        account_id text NOT NULL,
        video_id text NOT NULL,
        expires_at timestamptz NOT NULL,
        stream_until timestamptz
    );

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
        GRANT SELECT, INSERT, DELETE, UPDATE (stream_until) ON streamer_youtube_requests TO streamer_accounts_runtime;
    END IF;
END;
$$;
