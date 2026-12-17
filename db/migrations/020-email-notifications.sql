DO $migration$
BEGIN
  ALTER TABLE public.ss_email_events
    DROP CONSTRAINT IF EXISTS ss_email_events_event_key_check,
    ADD CONSTRAINT ss_email_events_event_key_check CHECK (event_key IN (
      'account.welcome',
      'agency.invited',
      'agency.activated',
      'benefit.redeemed',
      'subscription.cancellation-confirmed',
      'device.disconnected',
      'devices.disconnected',
      'checkout.abandoned'
    ));
END
$migration$;
