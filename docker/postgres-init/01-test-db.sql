-- Separate database for automated API tests.
CREATE DATABASE despensa_test OWNER despensa;
\connect despensa
CREATE EXTENSION IF NOT EXISTS unaccent;
\connect despensa_test
CREATE EXTENSION IF NOT EXISTS unaccent;
