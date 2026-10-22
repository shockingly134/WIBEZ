-- Selecting an existing option must not invalidate the votes about that plan.
ALTER TABLE activity_requests ADD COLUMN selected_window_index integer NOT NULL DEFAULT 0
  CHECK (selected_window_index >= 0);
--> statement-breakpoint
CREATE FUNCTION reset_selected_plan_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.preferred_windows IS DISTINCT FROM OLD.preferred_windows THEN
    NEW.selected_window_index := 0;
  END IF;
  IF jsonb_array_length(NEW.preferred_windows) > 0 AND
     NEW.selected_window_index >= jsonb_array_length(NEW.preferred_windows) THEN
    RAISE EXCEPTION 'Selected plan window is out of range' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER selected_plan_window_guard BEFORE UPDATE ON activity_requests
  FOR EACH ROW EXECUTE FUNCTION reset_selected_plan_window();
