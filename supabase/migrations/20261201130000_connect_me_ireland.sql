ALTER TABLE rate_cards
  DROP CONSTRAINT rate_cards_country_check,
  ADD CONSTRAINT rate_cards_country_check CHECK (country IN ('ES', 'US', 'IT', 'IE'));

ALTER TABLE calls
  DROP CONSTRAINT calls_destination_country_check,
  ADD CONSTRAINT calls_destination_country_check CHECK (destination_country IN ('ES', 'US', 'IT', 'IE')),
  DROP CONSTRAINT connect_only_italian,
  ADD CONSTRAINT calls_connect_me_country_language_check CHECK (
    (destination_country NOT IN ('IT', 'IE') AND language <> 'it')
    OR (task->>'type') IS NOT DISTINCT FROM 'connect_me'
  );
