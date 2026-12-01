-- Dart Scorator - Your darts night, on the big screen.
-- Copyright (C) 2026 Mike Schneider
--
-- This program is free software: you can redistribute it and/or modify
-- it under the terms of the GNU General Public License as published by
-- the Free Software Foundation, either version 3 of the License, or
-- (at your option) any later version.
--
-- This program is distributed in the hope that it will be useful,
-- but WITHOUT ANY WARRANTY; without even the implied warranty of
-- MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
-- GNU General Public License for more details.
--
-- You should have received a copy of the GNU General Public License
-- along with this program.  If not, see <https://www.gnu.org/licenses/>.

/*M!999999\- enable the sandbox mode */ 

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_history` (
  `game_id` varchar(50) NOT NULL,
  `game_type` varchar(10) NOT NULL,
  `game_format` varchar(20) NOT NULL,
  `checkin_rule` varchar(20) NOT NULL,
  `checkout_rule` varchar(20) NOT NULL,
  `num_sets` int(11) NOT NULL,
  `num_legs` int(11) NOT NULL,
  `game_start_datetime` datetime NOT NULL,
  `game_end_datetime` datetime NOT NULL,
  `game_duration` int(11) NOT NULL,
  `winner_id` int(11) DEFAULT NULL,
  PRIMARY KEY (`game_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `cricket_player_stats` (
  `game_id` varchar(50) NOT NULL,
  `player_id` int(11) NOT NULL,
  `marks` int(11) NOT NULL DEFAULT 0,
  `target_hits` text NOT NULL,
  PRIMARY KEY (`game_id`,`player_id`),
  KEY `cricket_player_id` (`player_id`),
  CONSTRAINT `cricket_stats_game` FOREIGN KEY (`game_id`) REFERENCES `game_history` (`game_id`) ON DELETE CASCADE,
  CONSTRAINT `cricket_stats_player` FOREIGN KEY (`player_id`) REFERENCES `players` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_player_stats` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `game_id` varchar(50) NOT NULL,
  `player_id` int(11) NOT NULL,
  `total_game_points` int(11) NOT NULL,
  `highest_total` int(11) NOT NULL,
  `checkout_opportunities` int(11) NOT NULL,
  `checkout_quote` decimal(5,2) NOT NULL,
  `successful_checkouts` int(11) NOT NULL,
  `game_average` decimal(10,6) NOT NULL,
  `game_throws` int(11) NOT NULL,
  `legs_played` int(11) NOT NULL,
  `sets_played` int(11) NOT NULL,
  `legs_lost` int(11) NOT NULL,
  `sets_lost` int(11) NOT NULL,
  `legs_won` int(11) NOT NULL,
  `sets_won` int(11) NOT NULL,
  `game_won` tinyint(1) NOT NULL,
  `game_lost` tinyint(1) NOT NULL,
  `num_180s` int(11) NOT NULL,
  `num_140s` int(11) NOT NULL,
  `num_100plus` int(11) NOT NULL,
  `num_60plus` int(11) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_game_player` (`game_id`,`player_id`),
  KEY `player_id` (`player_id`),
  CONSTRAINT `game_player_stats_ibfk_1` FOREIGN KEY (`game_id`) REFERENCES `game_history` (`game_id`) ON DELETE CASCADE,
  CONSTRAINT `game_player_stats_ibfk_2` FOREIGN KEY (`player_id`) REFERENCES `players` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_settings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `game_type` varchar(10) NOT NULL,
  `checkin_rule` varchar(20) NOT NULL,
  `checkout_rule` varchar(20) NOT NULL,
  `sets` int(11) NOT NULL,
  `legs` int(11) NOT NULL,
  `game_format` varchar(20) NOT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT NULL ON UPDATE current_timestamp(),
  `speech_language` varchar(20) NOT NULL,
  `speech_type` varchar(10) NOT NULL,
  `email_summary` tinyint(1) NOT NULL DEFAULT 0,
  `connect_config` text DEFAULT NULL,
  `cricket_config` text DEFAULT NULL,
  `around_config` text DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `player_averages` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `player_id` int(11) NOT NULL,
  `player_name` varchar(255) NOT NULL,
  `game_id` varchar(255) NOT NULL,
  `date_time` datetime NOT NULL,
  `game_average` float NOT NULL,
  PRIMARY KEY (`id`),
  KEY `player_id` (`player_id`),
  CONSTRAINT `player_averages_ibfk_1` FOREIGN KEY (`player_id`) REFERENCES `players` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `players` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `allTimeTotalGamePoints` int(11) DEFAULT 0,
  `allTimeHighestTotal` int(11) DEFAULT 0,
  `allTimeCheckoutOpportunities` int(11) DEFAULT 0,
  `allTimeCheckoutQuote` decimal(5,2) DEFAULT 0.00,
  `allTimeSuccessfulCheckouts` int(11) DEFAULT 0,
  `allTimeAverage` decimal(5,2) DEFAULT 0.00,
  `allTimeThrows` int(11) DEFAULT 0,
  `allTimeLegsPlayed` int(11) DEFAULT 0,
  `allTimeSetsPlayed` int(11) DEFAULT 0,
  `allTimeGamesPlayed` int(11) DEFAULT 0,
  `allTimeLegsLost` int(11) DEFAULT 0,
  `allTimeSetsLost` int(11) DEFAULT 0,
  `allTimeGamesLost` int(11) DEFAULT 0,
  `allTimeLegsWon` int(11) DEFAULT 0,
  `allTimeSetsWon` int(11) DEFAULT 0,
  `allTimeGamesWon` int(11) DEFAULT 0,
  `allTime180s` int(11) DEFAULT 0,
  `allTime140s` int(11) DEFAULT 0,
  `allTime100plus` int(11) DEFAULT 0,
  `allTime60plus` int(11) DEFAULT 0,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT NULL ON UPDATE current_timestamp(),
  `is_guest` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `player_name_audio` (
  `player_id` int(11) NOT NULL,
  `recorded_name` varchar(255) NOT NULL,
  `voice` varchar(32) NOT NULL,
  `revision` char(32) NOT NULL,
  `wav` mediumblob DEFAULT NULL,
  PRIMARY KEY (`player_id`),
  FOREIGN KEY (`player_id`) REFERENCES `players` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `selected_players` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `game_id` int(11) NOT NULL,
  `player_id` int(11) NOT NULL,
  `position` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `active_games` (
  `game_key` varchar(40) NOT NULL,
  `state` longtext NOT NULL,
  `version` int(11) NOT NULL DEFAULT 1,
  `client_id` varchar(40) NOT NULL DEFAULT '',
  `game_id` varchar(50) NOT NULL DEFAULT '',
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`game_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

