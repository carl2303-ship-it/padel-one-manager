-- Enable realtime so Tour (and others) receive payment_status / payment_method
-- updates on players without a full page refresh.
ALTER PUBLICATION supabase_realtime ADD TABLE public.players;
