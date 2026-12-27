-- Physics Arena: Normalized MySQL 8 Database Schema
-- This file is MySQL-specific. For Supabase/PostgreSQL, use
-- SUPABASE_POSTGRES_SCHEMA.sql instead.
CREATE DATABASE IF NOT EXISTS physics_arena CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE physics_arena;

CREATE TABLE users (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL,
  role ENUM('student', 'faculty', 'admin') NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  password_changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL
) ENGINE=InnoDB;

CREATE TABLE academic_years (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE physics_units (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT NOT NULL,
  unit_number TINYINT NOT NULL,
  name VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  syllabus TEXT NOT NULL,
  learning_materials_json JSON NOT NULL,
  UNIQUE KEY uq_year_unit (academic_year_id, unit_number),
  CONSTRAINT fk_unit_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_profiles (
  user_id BIGINT PRIMARY KEY,
  register_number VARCHAR(40) NOT NULL UNIQUE,
  department VARCHAR(120) NULL,
  academic_year_id BIGINT NOT NULL,
  dob_hash VARCHAR(255) NOT NULL,
  total_points INT NOT NULL DEFAULT 0,
  current_streak INT NOT NULL DEFAULT 0,
  longest_streak INT NOT NULL DEFAULT 0,
  last_active_date DATE NULL,
  total_challenges INT NOT NULL DEFAULT 0,
  total_correct INT NOT NULL DEFAULT 0,
  total_answered INT NOT NULL DEFAULT 0,
  CONSTRAINT fk_sp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sp_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id)
) ENGINE=InnoDB;

CREATE TABLE faculty_profiles (
  user_id BIGINT PRIMARY KEY,
  department VARCHAR(120) NOT NULL,
  designation VARCHAR(120) NOT NULL,
  assigned_year_ids_json JSON NOT NULL,
  assigned_unit_ids_json JSON NOT NULL,
  CONSTRAINT fk_fp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE questions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT NOT NULL,
  unit_id BIGINT NOT NULL,
  category ENUM('physics_quiz','equation_challenge','numerical_challenge','true_false','match_formula','abbreviation') NOT NULL,
  difficulty ENUM('easy','medium','difficult') NOT NULL,
  subtype VARCHAR(80) NULL,
  prompt TEXT NOT NULL,
  formula_latex TEXT NULL,
  given_values_json JSON NOT NULL,
  required_quantity VARCHAR(120) NULL,
  correct_answer TEXT NOT NULL,
  numerical_tolerance DOUBLE NOT NULL DEFAULT 2.0,
  expected_unit VARCHAR(40) NULL,
  options_json JSON NOT NULL,
  pairs_json JSON NOT NULL,
  explanation TEXT NOT NULL,
  step_by_step_json JSON NOT NULL,
  image_url VARCHAR(255) NULL,
  status ENUM('draft','pending_approval','published') NOT NULL DEFAULT 'published',
  created_by BIGINT NULL,
  approved_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_questions_lookup (academic_year_id, unit_id, category, difficulty, status),
  CONSTRAINT fk_q_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
  CONSTRAINT fk_q_unit FOREIGN KEY (unit_id) REFERENCES physics_units(id) ON DELETE CASCADE,
  CONSTRAINT fk_q_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_q_approver FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE document_imports (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  file_type VARCHAR(16) NOT NULL,
  academic_year_id BIGINT NOT NULL,
  unit_id BIGINT NOT NULL,
  category VARCHAR(40) NOT NULL,
  difficulty VARCHAR(20) NOT NULL,
  uploaded_by BIGINT NOT NULL,
  extracted_count INT NOT NULL DEFAULT 0,
  status ENUM('draft','pending_approval','published') NOT NULL DEFAULT 'draft',
  raw_preview_json JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_di_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  CONSTRAINT fk_di_unit FOREIGN KEY (unit_id) REFERENCES physics_units(id),
  CONSTRAINT fk_di_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE challenge_sessions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  academic_year_id BIGINT NOT NULL,
  unit_id BIGINT NULL,
  category VARCHAR(40) NOT NULL,
  difficulty VARCHAR(20) NOT NULL,
  question_count INT NOT NULL,
  timer_seconds INT NOT NULL,
  is_daily TINYINT(1) NOT NULL DEFAULT 0,
  daily_type VARCHAR(24) NULL,
  question_ids_json JSON NOT NULL,
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at DATETIME NULL,
  status ENUM('in_progress','completed') NOT NULL DEFAULT 'in_progress',
  correct_count INT NOT NULL DEFAULT 0,
  wrong_count INT NOT NULL DEFAULT 0,
  unanswered_count INT NOT NULL DEFAULT 0,
  academic_marks INT NOT NULL DEFAULT 0,
  max_academic_marks INT NOT NULL DEFAULT 0,
  points_awarded INT NOT NULL DEFAULT 0,
  accuracy_pct DOUBLE NOT NULL DEFAULT 0,
  time_taken_seconds INT NOT NULL DEFAULT 0,
  client_submission_id VARCHAR(80) NULL,
  source_platform VARCHAR(32) NOT NULL DEFAULT 'web',
  UNIQUE KEY uq_user_client_sub (user_id, client_submission_id),
  INDEX idx_sessions_user (user_id, status, submitted_at),
  CONSTRAINT fk_cs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  CONSTRAINT fk_cs_unit FOREIGN KEY (unit_id) REFERENCES physics_units(id)
) ENGINE=InnoDB;

CREATE TABLE student_answers (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT NOT NULL,
  question_id BIGINT NOT NULL,
  selected_answer TEXT NOT NULL,
  is_correct TINYINT(1) NOT NULL DEFAULT 0,
  answer_status ENUM('correct','wrong','unanswered') NOT NULL,
  time_spent_seconds INT NOT NULL DEFAULT 0,
  points_earned INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_session_question (session_id, question_id),
  CONSTRAINT fk_sa_session FOREIGN KEY (session_id) REFERENCES challenge_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_sa_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE points_transactions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  session_id BIGINT NULL,
  daily_challenge_id BIGINT NULL,
  points INT NOT NULL,
  reason VARCHAR(255) NOT NULL,
  kolkata_date DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pt_user_date (user_id, kolkata_date),
  CONSTRAINT fk_pt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pt_session FOREIGN KEY (session_id) REFERENCES challenge_sessions(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE daily_challenges (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kolkata_date DATE NOT NULL,
  daily_type ENUM('question','equation','numerical','five_quiz') NOT NULL,
  title VARCHAR(180) NOT NULL,
  question_ids_json JSON NOT NULL,
  reward_bonus INT NOT NULL DEFAULT 50,
  published_by BIGINT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_daily_date_type (kolkata_date, daily_type)
) ENGINE=InnoDB;

CREATE TABLE achievements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  description VARCHAR(255) NOT NULL,
  threshold_type VARCHAR(40) NOT NULL,
  threshold_value INT NOT NULL,
  icon_name VARCHAR(40) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE student_achievements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  achievement_id BIGINT NOT NULL,
  unlocked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_ach (user_id, achievement_id),
  CONSTRAINT fk_sach_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sach_ach FOREIGN KEY (achievement_id) REFERENCES achievements(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE videos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT NOT NULL,
  unit_id BIGINT NOT NULL,
  title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  duration_label VARCHAR(20) NOT NULL,
  video_url VARCHAR(255) NOT NULL,
  topic_tag VARCHAR(80) NOT NULL,
  created_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vid_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  CONSTRAINT fk_vid_unit FOREIGN KEY (unit_id) REFERENCES physics_units(id)
) ENGINE=InnoDB;

CREATE TABLE announcements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  target_year_id BIGINT NULL,
  priority ENUM('normal','important') NOT NULL DEFAULT 'normal',
  created_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(64) NULL,
  details TEXT NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB;
