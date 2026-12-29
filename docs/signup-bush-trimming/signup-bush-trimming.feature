@signup
Feature: New customer signs up for bush trimming
  As a prospective customer with a prefilled property address
  I want to get a quote, pick a plan, pay and see my service listed
  So that a pro can be assigned to trim my bushes

  Background:
    Given a prospective customer with the property "1016 Kirk Street, Orlando, FL 32808"

  # Risk: R1, R2, R4, R5
  @gate
  Scenario: Customer completes sign-up and sees the bush trimming service in their account
    When the customer requests bush trimming for the "Full Yard" with 3 shrubs under 5 ft, 0 between 5 and 10 ft, and 0 over 10 ft
    And the customer schedules the service "Every 2 months" starting on a new start date
    And the customer creates an account with a unique email and a valid test card
    And the customer agrees to the terms of service and books
    And the customer skips extra services and saves the property details
    Then the bush trimming service appears in their services as "Every 8 weeks"
    And the quote details show 3 shrubs under 5 ft

  # Risk: R4, R3
  @regression
  Scenario Outline: Chosen frequency is carried through to the customer's services
    When the customer requests bush trimming for the "Full Yard" with 3 shrubs under 5 ft
    And the customer schedules the service "<frequency>"
    And the customer completes payment and onboarding
    Then the service is listed with the label "<displayed>"

    Examples:
      | frequency      | displayed      |
      | Monthly        | Every 4 weeks  |
      | Every 2 Months | Every 8 weeks  |
      | Every 3 Months | Every 12 weeks |

  # Risk: R7
  @negative
  Scenario: Customer cannot book without accepting the terms of service
    Given the customer reached the account and payment step with a valid test card
    When the customer tries to book without agreeing to the terms of service
    Then the booking is refused with the message "Please accept our Terms of Service"

  # Risk: R1
  @negative
  Scenario: Declined card does not create a booking
    Given the customer reached the account and payment step
    When the customer pays with the declined test card "4000 0000 0000 0002"
    Then the booking is refused with a card error
    And the service does not appear in their services
