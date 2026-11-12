-- Do not inspect legacy window JSON when an unrelated field is updated.
-- Validate actual time/selection edits explicitly, before calling array functions.
CREATE OR REPLACE FUNCTION reset_selected_plan_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.preferred_windows IS NOT DISTINCT FROM OLD.preferred_windows
     AND NEW.selected_window_index IS NOT DISTINCT FROM OLD.selected_window_index THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.preferred_windows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Plan time options must be a JSON array' USING ERRCODE = '23514';
  END IF;
  IF NEW.preferred_windows IS DISTINCT FROM OLD.preferred_windows THEN
    NEW.selected_window_index := 0;
  END IF;
  IF (jsonb_array_length(NEW.preferred_windows) = 0 AND NEW.selected_window_index <> 0)
     OR (jsonb_array_length(NEW.preferred_windows) > 0 AND
         NEW.selected_window_index >= jsonb_array_length(NEW.preferred_windows)) THEN
    RAISE EXCEPTION 'Selected plan window is out of range' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
